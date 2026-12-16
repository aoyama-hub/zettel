// The bottom bar (pairs, draft, capture, settings) and, on wide screens, the ribbon down the side.
import { h, svg } from '../dom.js';
import { lastTab } from './list.js';

const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

const icon = (...children) => svg('svg', { viewBox: '0 0 24 24', width: 24, height: 24, 'aria-hidden': 'true', focusable: 'false' }, ...children);

// Two cards side by side, for pairs.
const pairsIcon = () => icon(
  svg('rect', { ...stroke, x: 3, y: 6, width: 8, height: 13, rx: 2 }),
  svg('rect', { ...stroke, x: 13, y: 6, width: 8, height: 13, rx: 2 }),
);

// A card leading to two others, for drafts.
const draftIcon = () => icon(
  svg('rect', { ...stroke, x: 8, y: 3, width: 8, height: 6, rx: 1.5 }),
  svg('rect', { ...stroke, x: 2.5, y: 15, width: 8, height: 6, rx: 1.5 }),
  svg('rect', { ...stroke, x: 13.5, y: 15, width: 8, height: 6, rx: 1.5 }),
  svg('path', { ...stroke, d: 'M12 9v3M6.5 15v-3h11v3' }),
);

// A camera shutter: capture.
const shutterIcon = () => icon(
  svg('circle', { ...stroke, cx: 12, cy: 12, r: 10 }),
  svg('circle', { cx: 12, cy: 12, r: 7, fill: 'currentColor' }),
);

// Sliders: settings (and the archive inside it).
const settingsIcon = () => icon(
  svg('path', { ...stroke, d: 'M3 7h11M18 7h3M3 12h3M10 12h11M3 17h8M15 17h6' }),
  svg('circle', { ...stroke, fill: 'var(--bg)', cx: 16, cy: 7, r: 2.2 }),
  svg('circle', { ...stroke, fill: 'var(--bg)', cx: 8, cy: 12, r: 2.2 }),
  svg('circle', { ...stroke, fill: 'var(--bg)', cx: 13, cy: 17, r: 2.2 }),
);

const sidebarIcon = () => icon(
  svg('rect', { ...stroke, x: 3, y: 4, width: 18, height: 16, rx: 2 }),
  svg('path', { ...stroke, d: 'M9 4v16' }),
);

const searchIcon = () => icon(
  svg('circle', { ...stroke, cx: 11, cy: 11, r: 6.5 }),
  svg('path', { ...stroke, d: 'M16 16l5 5' }),
);

const newIcon = () => icon(
  svg('path', { ...stroke, d: 'M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8M17.5 2v7M14 5.5h7' }),
);

/** The wide-screen icons, top to bottom. Each action is [label, shortcut, run]. */
export function ribbon(path, { sidebar, switcher, newNote }) {
  const action = ([label, keys, run], glyph) =>
    h('button', { type: 'button', class: 'nav-item', 'aria-label': label, title: `${label} (${keys})`, onClick: run }, glyph);
  const link = (to, label, glyph) =>
    h('a', {
      class: `nav-item${path === to ? ' active' : ''}`,
      href: `#${to}`,
      'aria-label': label,
      'aria-current': path === to ? 'page' : null,
      title: label,
    }, glyph);
  return [
    action(sidebar, sidebarIcon()),
    action(switcher, searchIcon()),
    action(newNote, newIcon()),
    link('/capture', 'Capture a fleeting note', shutterIcon()),
    link('/pairs', 'Pairs', pairsIcon()),
    link('/draft', 'Draft', draftIcon()),
    h('span', { class: 'spacer' }),
    link('/settings', 'Settings', settingsIcon()),
  ];
}

export function navBar(active) {
  const item = (key, href, label, glyph) =>
    h('a', {
      class: `nav-item${active === key ? ' active' : ''}${key === 'capture' ? ' shutter' : ''}`,
      href,
      'aria-label': label,
      'aria-current': active === key ? 'page' : null,
      title: label,
      // Tapping the icon you're already on goes back to the notes.
      onClick: (e) => {
        if (active !== key) return;
        e.preventDefault();
        location.hash = `#/${lastTab()}`;
      },
    }, glyph);

  return h('nav', { class: 'bottom-nav', 'aria-label': 'Main' },
    item('pairs', '#/pairs', 'Pairs', pairsIcon()),
    item('draft', '#/draft', 'Draft', draftIcon()),
    item('capture', '#/capture', 'New note', shutterIcon()),
    item('settings', '#/settings', 'Settings', settingsIcon()),
  );
}
