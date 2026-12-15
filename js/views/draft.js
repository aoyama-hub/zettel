// Draft: pick permanent notes, connect them in the order you want to write, and push them to md-stylizer.
// The writing itself happens there; nothing here changes a note.
import { boardMarkdown, leadsTo, readingOrder } from '../board.js';
import { h, svg, toast } from '../dom.js';
import { renderMarkdown } from '../markdown.js';
import { slugify } from '../note.js';
import { encPath, isLocal, pushDraft } from '../storage.js';
import * as store from '../store.js';

const BOARD = 'zk.board';
const CARD_W = 230;
const GAP_X = 30;
const GAP_Y = 56;
const EDGE = 24;

const emptyBoard = () => ({ id: crypto.randomUUID(), title: '', cards: [], arrows: [] });

function readBoard() {
  try {
    const saved = JSON.parse(localStorage.getItem(BOARD));
    if (saved?.id && Array.isArray(saved.cards) && Array.isArray(saved.arrows)) return saved;
  } catch {}
  return emptyBoard();
}

/** md-stylizer runs on the same machine: port 8010 there, port 8443 over Tailscale. */
const stylizerUrl = (file) => {
  const here = ['localhost', '127.0.0.1'].includes(location.hostname);
  return `${here ? `http://${location.hostname}:8010` : `https://${location.hostname}:8443`}/#draft=${encodeURIComponent(file)}`;
};

export function draftView(root) {
  let board = readBoard();
  let selected = board.cards.at(-1)?.path ?? null; // the next note picked goes after this card
  let linking = null; // the card waiting for a tap on the note it leads to
  let pushed = '';
  const elements = new Map(); // path -> card element

  const noteFor = (path) => store.state.notes.get(path);
  const cardFor = (path) => board.cards.find((c) => c.path === path);
  const titleOf = (card) => noteFor(card.path)?.title ?? card.title;

  // ---- the board ----

  const arrowsLayer = svg('svg', { class: 'flow-arrows', 'aria-hidden': 'true' });
  const canvas = h('div', { class: 'flow-canvas' });
  const empty = h('p', { class: 'empty' }, 'Pick a permanent note to start. Each one you add follows the selected card.');
  const scroller = h('div', {
    class: 'flow-board scroll',
    onClick: (e) => {
      if (e.target.closest('.flow-card, .flow-cut')) return;
      linking = null;
      selected = null; // the next note starts a new line
      mark();
    },
  }, empty, canvas);

  const resolveWiki = (title) => {
    const n = store.findByTitle(title);
    return n ? { exists: true, href: `#/note/${encPath(n.path)}` } : { exists: false, href: `#/new?title=${encodeURIComponent(title)}` };
  };

  function cardElement(card) {
    const note = noteFor(card.path);
    const title = titleOf(card);
    const connect = h('button', {
      type: 'button',
      class: 'quiet flow-connect',
      'aria-label': `Connect ${title} to another note`,
      onPointerdown: (e) => startArrow(e, card, connect),
      onClick: () => {
        if (connect.dragged) return;
        linking = linking === card.path ? null : card.path;
        mark();
      },
    }, 'Leads to');
    const mode = h('button', {
      type: 'button',
      class: 'quiet',
      'aria-pressed': String(card.mode === 'link'),
      title: 'Push only a link to this note, without its text',
      onClick: () => {
        card.mode = card.mode === 'link' ? 'text' : 'link';
        render();
      },
    }, card.mode === 'link' ? 'Link only' : 'With text');
    const el = h('article', {
      class: `flow-card${card.mode === 'link' ? ' link-only' : ''}`,
      onClick: (e) => {
        if (linking && linking !== card.path) {
          e.preventDefault();
          e.stopPropagation();
          const from = linking;
          linking = null;
          addArrow(from, card.path);
        } else if (!e.target.closest('button, a')) {
          selected = card.path;
          mark();
        }
      },
    },
      h('header', { class: 'flow-head', onPointerdown: (e) => startMove(e, card) },
        h('span', { class: 'flow-num' }),
        h('button', { type: 'button', class: 'flow-title', onClick: () => { if (!linking) { selected = card.path; mark(); } } }, title),
      ),
      note
        ? card.mode === 'text' && h('div', { class: 'prose flow-body' }, renderMarkdown(note.body.trim() || '(empty)', { resolveWiki }))
        : h('p', { class: 'hint flow-body' }, store.state.ready ? 'This note was renamed or deleted. It will be left out.' : 'Loading…'),
      h('footer', { class: 'flow-tools' },
        note && mode,
        h('button', { type: 'button', class: 'quiet', 'aria-label': `Take ${title} off the board`, onClick: () => remove(card) }, 'Remove'),
        connect,
      ),
    );
    el.style.left = `${card.x}px`;
    el.style.top = `${card.y}px`;
    return el;
  }

  /** Rebuild the cards. Positions and arrows are drawn after, since they need the cards' heights. */
  function render() {
    canvas.replaceChildren(arrowsLayer);
    elements.clear();
    for (const card of board.cards) {
      const el = cardElement(card);
      elements.set(card.path, el);
      canvas.append(el);
    }
    empty.hidden = board.cards.length > 0;
    canvas.hidden = !board.cards.length;
    mark();
    drawArrows();
    changed();
  }

  /** Selection, connecting state and reading numbers, without rebuilding anything. */
  function mark() {
    const numbers = new Map(readingOrder(board.cards.filter((c) => noteFor(c.path)), board.arrows).map(({ card }, i) => [card.path, i + 1]));
    for (const [path, el] of elements) {
      el.classList.toggle('selected', path === selected);
      el.classList.toggle('linking', path === linking);
      el.querySelector('.flow-num').textContent = numbers.get(path) ?? '–';
    }
    scroller.classList.toggle('choosing', Boolean(linking));
    const from = linking && cardFor(linking);
    const after = selected && cardFor(selected);
    status.textContent = from ? `Tap the note that “${titleOf(from)}” leads to.`
      : pushed || (after ? `Next note goes after “${titleOf(after)}”.` : board.cards.length ? 'Next note starts a new line.' : '');
  }

  const bottomOf = (card) => card.y + (elements.get(card.path)?.offsetHeight ?? 120);

  const curve = (x1, y1, x2, y2) => {
    const bend = Math.max(28, Math.abs(y2 - y1) / 2);
    return `M${x1} ${y1}C${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`;
  };

  function drawArrows(loose) {
    canvas.querySelectorAll('.flow-cut').forEach((el) => el.remove());
    const head = svg('marker', { id: 'flow-head', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 8, markerHeight: 8, orient: 'auto' },
      svg('path', { d: 'M0 0L8 4L0 8z', fill: 'currentColor' }));
    const lines = [];
    const line = (d) => svg('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'marker-end': 'url(#flow-head)' });
    for (const arrow of board.arrows) {
      const [a, b] = [cardFor(arrow.from), cardFor(arrow.to)];
      const [x1, y1, x2, y2] = [a.x + CARD_W / 2, bottomOf(a), b.x + CARD_W / 2, b.y - 2];
      lines.push(line(curve(x1, y1, x2, y2)));
      const cut = h('button', {
        type: 'button',
        class: 'flow-cut',
        'aria-label': `Remove the arrow from ${titleOf(a)} to ${titleOf(b)}`,
        onClick: () => {
          board.arrows = board.arrows.filter((other) => other !== arrow);
          render();
        },
      }, '×');
      cut.style.left = `${(x1 + x2) / 2}px`;
      cut.style.top = `${(y1 + y2) / 2}px`;
      canvas.append(cut);
    }
    if (loose) lines.push(line(curve(...loose)));
    arrowsLayer.replaceChildren(svg('defs', {}, head), ...lines);
    const width = Math.max(0, ...board.cards.map((c) => c.x + CARD_W)) + EDGE;
    const height = Math.max(0, ...board.cards.map(bottomOf)) + EDGE * 3;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    arrowsLayer.setAttribute('width', width);
    arrowsLayer.setAttribute('height', height);
  }

  // ---- changing it ----

  function changed() {
    try { localStorage.setItem(BOARD, JSON.stringify(board)); } catch {}
    pushBtn.disabled = !isLocal || !board.cards.some((c) => noteFor(c.path));
    clearBtn.disabled = !board.cards.length;
    showNotes();
  }

  function addNote(note) {
    if (cardFor(note.path)) {
      selected = note.path;
      mark();
      elements.get(note.path).scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    const parent = selected && cardFor(selected);
    const below = parent ? bottomOf(parent) + GAP_Y : EDGE;
    let x = parent ? parent.x : EDGE;
    // Step right past anything already sitting there.
    const blocked = () => board.cards.find((c) => Math.abs(c.x - x) < CARD_W + GAP_X / 2 && c.y < below + 150 && bottomOf(c) + 16 > below);
    for (let hit = blocked(); hit; hit = blocked()) x = hit.x + CARD_W + GAP_X;
    const card = { path: note.path, title: note.title, x, y: below, mode: 'text' };
    board.cards.push(card);
    if (parent) board.arrows.push({ from: parent.path, to: card.path });
    selected = card.path;
    pushed = '';
    render();
    elements.get(card.path).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function addArrow(from, to) {
    pushed = '';
    if (from === to || board.arrows.some((a) => a.from === from && a.to === to)) return mark();
    if (leadsTo(board.arrows, to, from)) {
      mark();
      return toast('That would make a loop');
    }
    board.arrows.push({ from, to });
    render();
  }

  function remove(card) {
    // Close the gap, so taking one note out of a line does not split the line in two.
    const before = board.arrows.filter((a) => a.to === card.path).map((a) => a.from);
    const after = board.arrows.filter((a) => a.from === card.path).map((a) => a.to);
    board.cards = board.cards.filter((c) => c !== card);
    board.arrows = board.arrows.filter((a) => a.from !== card.path && a.to !== card.path);
    if (before.length === 1 || after.length === 1) {
      for (const from of before) for (const to of after) if (!board.arrows.some((a) => a.from === from && a.to === to)) board.arrows.push({ from, to });
    }
    if (selected === card.path) selected = before[0] ?? null;
    if (linking === card.path) linking = null;
    pushed = '';
    render();
  }

  /** Follow one pointer until it lifts. Nothing counts as a drag until it has moved a little. */
  function track(e, { move, end }) {
    if (e.button) return;
    const start = [e.clientX, e.clientY];
    let dragging = false;
    const onMove = (m) => {
      if (m.pointerId !== e.pointerId) return;
      if (!dragging && Math.hypot(m.clientX - start[0], m.clientY - start[1]) < 6) return;
      dragging = true;
      move(m, m.clientX - start[0], m.clientY - start[1]);
    };
    const stop = (u) => {
      if (u.pointerId !== e.pointerId) return;
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', stop);
      document.removeEventListener('pointercancel', stop);
      end(u, dragging && u.type === 'pointerup');
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', stop);
    document.addEventListener('pointercancel', stop);
  }

  function startMove(e, card) {
    const [x, y] = [card.x, card.y];
    track(e, {
      move: (_, dx, dy) => {
        card.x = Math.max(0, Math.round(x + dx));
        card.y = Math.max(0, Math.round(y + dy));
        const el = elements.get(card.path);
        el.style.left = `${card.x}px`;
        el.style.top = `${card.y}px`;
        drawArrows();
        mark();
      },
      end: changed,
    });
  }

  function startArrow(e, card, button) {
    button.dragged = false;
    track(e, {
      move: (m) => {
        button.dragged = true;
        const box = canvas.getBoundingClientRect();
        drawArrows([card.x + CARD_W / 2, bottomOf(card), m.clientX - box.left, m.clientY - box.top]);
      },
      end: (u, dropped) => {
        const over = dropped && document.elementFromPoint(u.clientX, u.clientY)?.closest('.flow-card');
        const target = over && [...elements].find(([, el]) => el === over)?.[0];
        if (target) addArrow(card.path, target);
        drawArrows();
      },
    });
  }

  // ---- the picker ----

  const list = h('ul', { class: 'flow-notes scroll' });
  const search = h('input', {
    class: 'search', type: 'search', placeholder: 'Search permanent notes', 'aria-label': 'Search permanent notes', onInput: () => showNotes(),
  });

  function showNotes() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = store.permanentNotes()
      .filter((n) => {
        const text = `${n.title}\n${n.body}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort((a, b) => a.title.localeCompare(b.title));
    list.replaceChildren(...matches.map((n) => {
      const on = Boolean(cardFor(n.path));
      return h('li', {},
        h('button', { type: 'button', class: `flow-note${on ? ' on' : ''}`, onClick: () => addNote(n) },
          h('span', { class: 'flow-note-title' }, n.title),
          h('span', { class: 'flow-note-line' }, on ? 'On the board' : n.firstLine),
        ));
    }));
    if (!matches.length) {
      list.append(h('li', { class: 'hint' }, !store.state.ready ? 'Loading…' : words.length ? 'No notes match.' : 'No permanent notes yet.'));
    }
  }

  // ---- pushing ----

  const title = h('input', {
    class: 'flow-name', type: 'text', maxLength: 200, value: board.title, placeholder: 'Name this draft', 'aria-label': 'Draft name',
    onInput: () => {
      board.title = title.value;
      pushed = '';
      changed();
      mark();
    },
  });

  async function push() {
    const name = board.title.trim().replace(/\s+/g, ' ');
    if (!name) {
      title.focus();
      return toast('Name the draft first');
    }
    pushBtn.disabled = true;
    // Opened now, while the tap still counts: browsers block a window opened after waiting.
    const page = window.open('', '_blank');
    try {
      const file = await pushDraft({
        name: slugify(name) || 'draft',
        board: board.id,
        text: boardMarkdown({ ...board, title: name }, noteFor),
      });
      pushed = `Pushed to md-stylizer as ${file}.`;
      const url = stylizerUrl(file);
      if (page) page.location.replace(url);
      else location.href = url;
    } catch (err) {
      page?.close();
      toast(err.message);
    }
    changed();
    mark();
  }

  const status = h('p', { class: 'hint-inline flow-status', role: 'status' });
  const pushBtn = h('button', { type: 'button', class: 'primary', onClick: push }, 'Push to md-stylizer');
  let disarm;
  const clearBtn = h('button', {
    type: 'button',
    class: 'quiet',
    onClick: () => {
      if (!clearBtn.classList.contains('armed')) {
        clearBtn.classList.add('armed');
        clearBtn.textContent = 'Clear it?';
        disarm = setTimeout(resetClear, 3000);
        return;
      }
      resetClear();
      board = emptyBoard();
      title.value = '';
      selected = linking = null;
      pushed = '';
      render();
    },
  }, 'New board');
  function resetClear() {
    clearTimeout(disarm);
    clearBtn.classList.remove('armed');
    clearBtn.textContent = 'New board';
  }

  const onKey = (e) => {
    if (e.key !== 'Escape' || !linking) return;
    linking = null;
    mark();
  };
  document.addEventListener('keydown', onKey);

  root.replaceChildren(
    h('main', { class: 'view flow' },
      h('header', { class: 'flow-bar' },
        h('h1', { class: 'page-heading' }, 'Draft'),
        title,
        clearBtn,
        pushBtn,
      ),
      h('div', { class: 'flow-panes' },
        h('section', { class: 'flow-picker', 'aria-label': 'Permanent notes' }, search, list),
        h('section', { class: 'flow-main', 'aria-label': 'Board' }, scroller, status),
      ),
    ),
  );
  render();
  if (!isLocal) pushed = 'Pushing needs the Zettel server on your laptop.';
  mark();

  const unsubscribe = store.subscribe(render);
  if (!store.state.ready) store.loadCached().then(() => store.refresh());

  return () => {
    unsubscribe();
    clearTimeout(disarm);
    document.removeEventListener('keydown', onKey);
  };
}
