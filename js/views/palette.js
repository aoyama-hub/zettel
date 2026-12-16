// The box that opens over a wide screen to jump to a note or run a command: type, arrow keys, Enter.
import { h, keepFocus } from '../dom.js';

const MAX = 12;

/**
 * search(query) returns the rows to offer, best first: [{ label, hint, run(newTab) }].
 * Opening another palette closes this one; opening the same one again just closes it.
 */
export function openPalette({ placeholder, search }) {
  const open = document.querySelector('.palette');
  if (open) {
    const same = open.getAttribute('aria-label') === placeholder;
    open.close();
    if (same) return;
  }

  let items = [];
  let active = 0;

  const list = h('ul', { class: 'palette-list', role: 'listbox' });
  const input = h('input', {
    type: 'text',
    placeholder,
    'aria-label': placeholder,
    autocomplete: 'off',
    spellcheck: false,
    onInput: find,
  });
  const dialog = h('dialog', {
    class: 'palette',
    'aria-label': placeholder,
    onKeydown,
    onClose: () => dialog.remove(),
    onClick: (e) => { if (e.target === dialog) dialog.close(); }, // outside the box
  }, h('div', { class: 'palette-box' }, input, list));

  function find() {
    active = 0;
    items = search(input.value.trim()).slice(0, MAX);
    render();
  }

  function render() {
    list.replaceChildren(...items.map((item, i) =>
      h('li', {
        role: 'option',
        class: i === active ? 'active' : '',
        'aria-selected': String(i === active),
        onMousedown: keepFocus,
        onClick: (e) => choose(item, e.ctrlKey || e.metaKey),
      }, h('span', { class: 'palette-label' }, item.label), item.hint && h('span', { class: 'palette-hint' }, item.hint))));
    if (!items.length) list.append(h('li', { class: 'palette-none' }, 'Nothing found.'));
    list.children[active].scrollIntoView({ block: 'nearest' });
  }

  function choose(item, newTab) {
    dialog.close(); // first, so focus goes back before the command moves it
    item.run(newTab);
  }

  function onKeydown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) active = (active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      render();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (items.length) choose(items[active], e.ctrlKey || e.metaKey);
    }
    // The screen underneath must not act on what is typed here. Only the palettes' own shortcuts get through.
    if (!(e.ctrlKey || e.metaKey) || !['o', 'p'].includes(e.key)) e.stopPropagation();
  }

  document.body.append(dialog);
  dialog.showModal();
  input.focus();
  find();
}
