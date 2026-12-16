import { getConfig, persistStorage, setLocalMode } from './config.js';
import { isLocal } from './storage.js';
import { runCleanup } from './cleanup.js';
import { h } from './dom.js';
import * as store from './store.js';
import { captureView } from './views/capture.js';
import { configView } from './views/config.js';
import { draftView } from './views/draft.js';
import { editorView } from './views/editor.js';
import { lastTab, listView } from './views/list.js';
import { navBar } from './views/nav.js';
import { referenceView } from './views/reference.js';
import { pairsView } from './views/pairs.js';
import { settingsView } from './views/settings.js';
import { createWorkspace, lastOpen } from './views/workspace.js';

setLocalMode(isLocal);

const root = document.getElementById('app');
const viewHost = h('div', { class: 'view-host' });
root.replaceChildren(viewHost);
let teardown = null;
let nav = null;
let workspace = null; // only while the window is wide

const wide = window.matchMedia('(min-width: 1000px)');

const LIST_TABS = ['/fleeting', '/permanent', '/refs', '/archive'];
// Screens that keep the bottom bar; the capture, editor and reference screens are full-screen.
const NAV_ACTIVE = { '/pairs': 'pairs', '/draft': 'draft', '/settings': 'settings', '/archive': 'settings' };

function syncNav(path) {
  const show = !workspace && (path in NAV_ACTIVE || LIST_TABS.includes(path));
  const active = NAV_ACTIVE[path] || null;
  nav?.remove();
  nav = null;
  if (show) {
    nav = navBar(active);
    root.append(nav);
  }
}

/** Put the wide-screen layout up or take it down, around whatever screen is open. */
function syncWorkspace() {
  const want = wide.matches && Boolean(getConfig());
  if (want === Boolean(workspace)) return;
  workspace?.destroy();
  workspace = want ? createWorkspace(root, viewHost) : null;
}

/** Addresses of the lists, which on a wide screen are in the sidebar rather than a screen of their own. */
const isList = (path) => path === '/notes' || (LIST_TABS.includes(path) && path !== '/archive');

function route() {
  const [path, query = ''] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query);

  if (!getConfig() && path !== '/config') {
    location.replace('#/config');
    return;
  }
  if (getConfig() && path === '/config') {
    location.replace('#/settings');
    return;
  }

  syncWorkspace();
  if (workspace && isList(path)) {
    if (path !== '/notes') workspace.showList(path.slice(1));
    location.replace('#/');
    return;
  }

  workspace?.leaving();
  teardown?.();
  teardown = null;
  syncNav(path);

  if (path === '/config') teardown = configView(viewHost);
  else if (path === '/' && workspace) workspace.home();
  else if (path === '/' || path === '/notes') {
    // The lists are the home screen: reopen whichever tab was used last.
    location.replace(`#/${lastTab()}`);
    return;
  } else if (LIST_TABS.includes(path)) teardown = listView(viewHost, { tab: path.slice(1) });
  else if (path === '/pairs') teardown = pairsView(viewHost);
  else if (path === '/draft') teardown = draftView(viewHost);
  else if (path === '/settings') teardown = settingsView(viewHost);
  else if (path === '/capture') teardown = captureView(viewHost);
  else if (path.startsWith('/ref/')) teardown = referenceView(viewHost, { name: decodeURIComponent(path.slice('/ref/'.length)) });
  else if (path.startsWith('/note/')) {
    const notePath = path.slice('/note/'.length).split('/').map(decodeURIComponent).join('/');
    teardown = editorView(viewHost, { path: notePath, from: params.get('from') });
  } else if (path === '/new') {
    const seeded = (params.get('links') || '').split('|').map(decodeURIComponent).filter(Boolean);
    teardown = editorView(viewHost, { title: params.get('title'), from: params.get('from'), links: seeded });
  } else {
    location.replace(`#/${lastTab()}`);
    return;
  }
  workspace?.arrived(location.hash || '#/');
}

// Crossing the width leaves an open note as it is, unsaved typing included. Only the lists change places.
wide.addEventListener('change', () => {
  const path = location.hash.slice(1).split('?')[0] || '/';
  if (path === '/' || isList(path)) {
    if (wide.matches) history.replaceState(null, '', lastOpen());
    return route();
  }
  syncWorkspace();
  syncNav(path);
  workspace?.arrived(location.hash);
});

// Size the app to the visual viewport so bottom bars sit above the on-screen keyboard.
function fitViewport() {
  const vv = window.visualViewport;
  const style = document.documentElement.style;
  style.setProperty('--app-h', `${vv ? vv.height : window.innerHeight}px`);
  style.setProperty('--app-top', `${vv ? vv.offsetTop : 0}px`);
}

// When the keyboard opens, a plain field further down a list would end up under it. (Notes look after themselves.)
function revealField() {
  requestAnimationFrame(() => {
    if (document.activeElement?.matches('input, textarea')) document.activeElement.scrollIntoView({ block: 'nearest' });
  });
}
window.visualViewport?.addEventListener('resize', fitViewport);
window.visualViewport?.addEventListener('resize', revealField);
window.visualViewport?.addEventListener('scroll', fitViewport);
window.addEventListener('resize', fitViewport);
fitViewport();

window.addEventListener('hashchange', route);
window.addEventListener('online', () => store.flushOutbox());
// Coming back to the app (e.g. after writing on another device): commit pending captures, pick up remote changes.
let lastRefresh = Date.now();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !getConfig()) return;
  store.flushOutbox();
  if (Date.now() - lastRefresh > 60_000) {
    lastRefresh = Date.now();
    store.refresh().then(() => runCleanup());
  }
});

// A launcher saved from the setup screen reopens at #/config. Once set up, start on the lists instead.
if (getConfig() && location.hash.startsWith('#/config')) history.replaceState(null, '', `${location.pathname}${location.search}#/`);

// On a wide screen, start on the tab that was in front last time.
if (wide.matches && getConfig() && ['', '#/'].includes(location.hash)) history.replaceState(null, '', lastOpen());

route();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

if (getConfig()) {
  persistStorage();
  store.flushOutbox();
  // Warm the index in the background so autocomplete and the list are ready.
  store.loadCached().then(() => store.refresh()).then(() => runCleanup());
}
