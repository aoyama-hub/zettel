// [[wikilink]] autocomplete for the live editor: typing "[[" opens a dropdown of note titles.
import { h, keepFocus } from './dom.js';

const MAX = 8;

export function attachWikilinkAutocomplete(editor, getTitles) {
  const menu = h('ul', { class: 'ac', role: 'listbox', hidden: true });
  document.body.append(menu);
  let items = [];
  let active = 0;
  let start = -1;

  function update() {
    const pos = editor.selectionStart;
    if (pos !== editor.selectionEnd) return close();
    const m = editor.value.slice(0, pos).match(/\[\[([^\[\]\n|#]*)$/);
    if (!m) return close();
    start = pos - m[1].length;
    items = rank(getTitles(), m[1].trim().toLowerCase());
    if (!items.length) return close();
    active = 0;
    render();
    position();
  }

  function rank(titles, q) {
    const starts = [];
    const contains = [];
    for (const t of titles) {
      const k = t.toLowerCase();
      if (k.startsWith(q)) starts.push(t);
      else if (k.includes(q)) contains.push(t);
    }
    const byName = (a, b) => a.localeCompare(b);
    return [...starts.sort(byName), ...contains.sort(byName)].slice(0, MAX);
  }

  function render() {
    menu.replaceChildren(
      ...items.map((t, i) =>
        h('li', {
          role: 'option',
          class: i === active ? 'active' : '',
          'aria-selected': String(i === active),
          onPointerdown: keepFocus,
          onMousedown: keepFocus,
          onClick: () => choose(i),
        }, t),
      ),
    );
    menu.hidden = false;
  }

  function position() {
    const caret = editor.caretBox();
    const vv = window.visualViewport;
    const viewTop = vv ? vv.offsetTop : 0;
    const viewH = vv ? vv.height : window.innerHeight;
    const viewW = vv ? vv.width : window.innerWidth;
    const mh = menu.offsetHeight;
    const mw = menu.offsetWidth;
    let top = caret.top + caret.height + 4;
    if (top + mh > viewTop + viewH - 8 && caret.top - mh - 4 > viewTop) top = caret.top - mh - 4;
    menu.style.top = `${top}px`;
    menu.style.left = `${Math.max(8, Math.min(caret.left, viewW - mw - 8))}px`;
  }

  function choose(i) {
    const title = items[i];
    const pos = editor.selectionStart;
    const closed = editor.value.slice(pos).startsWith(']]');
    editor.insertAt(start, pos, closed ? title : `${title}]]`);
    if (closed) editor.setSelectionRange(start + title.length + 2, start + title.length + 2);
    close();
  }

  function close() {
    menu.hidden = true;
    items = [];
  }

  function onKeydown(e) {
    if (menu.hidden || e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      render();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  }

  const onScroll = () => {
    if (!menu.hidden) position();
  };

  const onKeyup = (e) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) update();
  };

  editor.addEventListener('keydown', onKeydown);
  editor.addEventListener('keyup', onKeyup);
  editor.addEventListener('input', update);
  editor.addEventListener('click', update);
  editor.addEventListener('blur', close);
  editor.addEventListener('scroll', onScroll);

  const destroy = () => {
    editor.removeEventListener('keydown', onKeydown);
    editor.removeEventListener('keyup', onKeyup);
    editor.removeEventListener('input', update);
    editor.removeEventListener('click', update);
    editor.removeEventListener('blur', close);
    editor.removeEventListener('scroll', onScroll);
    menu.remove();
  };
  return { update, close, destroy };
}
