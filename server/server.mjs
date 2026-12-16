// Local Zettel server: serves the app and keeps the notes as plain files on disk.
// No dependencies — plain Node. Every write is committed to the notes repo, and pushed in the
// background when a remote exists, so GitHub stays an off-site copy rather than the live store.
//
//   node server/server.mjs
//
// Environment:
//   ZETTEL_NOTES   folder holding fleeting/ literature/ permanent/   (default ../notes)
//   ZETTEL_PORT    port to listen on                                  (default 8787)
//   ZETTEL_HOST    interface to bind                                  (default 0.0.0.0)
//   ZETTEL_TOKEN   if set, every /api call must send it as ?t= or an Authorization header
//   ZETTEL_DRAFTS  folder the Draft page pushes to, read by md-stylizer   (default ../drafts)
//   ZETTEL_PUSH    "0" to keep commits local and never push           (default push when a remote exists)
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractLinks, serializeNote, timestampName } from '../js/note.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(HERE, '..');
const NOTES_DIR = path.resolve(process.env.ZETTEL_NOTES || path.join(APP_DIR, '..', 'notes'));
const DRAFTS_DIR = path.resolve(process.env.ZETTEL_DRAFTS || path.join(APP_DIR, '..', 'drafts'));
const PORT = Number(process.env.ZETTEL_PORT || 8787);
const HOST = process.env.ZETTEL_HOST || '0.0.0.0';
const TOKEN = process.env.ZETTEL_TOKEN || '';
const PUSH = process.env.ZETTEL_PUSH !== '0';
const PUSH_DELAY = 30_000;

const NOTE_FOLDERS = ['fleeting', 'literature', 'permanent'];
// Only these paths may be read or written. Anything else is rejected before it reaches the disk.
const WRITABLE = new RegExp(`^(${NOTE_FOLDERS.join('|')})/[^/\\\\]+\\.md$`);
const READABLE = new RegExp(`^((${NOTE_FOLDERS.join('|')})/[^/\\\\]+\\.md|pairs/[^/\\\\]+\\.json)$`);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ---- git ----

const git = (args, opts = {}) =>
  new Promise((resolve) => {
    const child = spawn('git', args, { cwd: NOTES_DIR, ...opts });
    let out = '';
    let err = '';
    child.stdout?.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { err += d; });
    child.on('error', () => resolve({ code: -1, out: '', err: 'git not found' }));
    child.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
  });

let hasGit = false;
let hasRemote = false;
let pushTimer = null;
let committing = Promise.resolve();

/** One commit at a time, queued, so parallel saves can't race each other. */
function commit(message) {
  if (!hasGit) return committing;
  committing = committing.then(async () => {
    const status = await git(['status', '--porcelain']);
    if (!status.out) return;
    await git(['add', '-A']);
    const done = await git(['commit', '-m', message]);
    if (done.code !== 0) console.error('commit failed:', done.err.split('\n')[0]);
    schedulePush();
  }).catch(() => {});
  return committing;
}

function schedulePush() {
  if (!PUSH || !hasRemote) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(async () => {
    const res = await git(['push']);
    if (res.code !== 0) console.error('push failed (will retry on the next change):', res.err.split('\n')[0]);
  }, PUSH_DELAY);
}

// ---- notes on disk ----

const blobSha = (text) => {
  const body = Buffer.from(text, 'utf8');
  return createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
};

const safePath = (p, pattern) => {
  const clean = String(p || '').replace(/\\/g, '/');
  if (!pattern.test(clean)) return null;
  const full = path.resolve(NOTES_DIR, clean);
  return full.startsWith(NOTES_DIR + path.sep) ? { clean, full } : null;
};

async function listNotes() {
  const out = [];
  for (const folder of NOTE_FOLDERS) {
    const dir = path.join(NOTES_DIR, folder);
    const names = await readdir(dir).catch(() => []);
    for (const name of names) {
      if (!name.endsWith('.md')) continue;
      const text = await readFile(path.join(dir, name), 'utf8').catch(() => null);
      if (text == null) continue;
      out.push({ path: `${folder}/${name}`, sha: blobSha(text) });
    }
  }
  return out;
}

async function readNote(target) {
  const text = await readFile(target.full, 'utf8');
  return { sha: blobSha(text), text };
}

async function writeNote(target, text) {
  await mkdir(path.dirname(target.full), { recursive: true });
  await writeFile(target.full, text, 'utf8');
  return blobSha(text);
}

// ---- drafts ----

const DRAFT_NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}-]{0,99}$/u;
const BOARD_ID = /^[a-z0-9-]{8,40}$/;

/**
 * Write a pushed board as <name>.md. Pushing the same board again replaces its file; a file that belongs to
 * anything else is never overwritten, the new one gets a number instead.
 */
async function writeDraft(name, board, text) {
  await mkdir(DRAFTS_DIR, { recursive: true });
  for (let n = 1; ; n++) {
    const file = `${name}${n > 1 ? `-${n}` : ''}.md`;
    const full = path.join(DRAFTS_DIR, file);
    const current = await readFile(full, 'utf8').catch((err) => {
      if (err.code === 'ENOENT') return null;
      throw err;
    });
    if (current != null && !current.split('\n---\n')[0].split('\n').includes(`zettel_board: ${board}`)) continue;
    if (current === text) return file;
    const temporary = path.join(DRAFTS_DIR, `.${board}.tmp`);
    await writeFile(temporary, text, 'utf8');
    await rename(temporary, full); // md-stylizer watches this folder and must never read half a file
    return file;
  }
}

// ---- captures from other programs on this machine ----

const LINK_TITLE = /^[^\[\]\n]{1,300}$/;

/** Save text as a new fleeting note, linked to the given notes. Returns its path. */
async function captureNote(text, links) {
  const there = new Set(extractLinks(text).map((title) => title.toLowerCase()));
  const added = links.filter((title) => !there.has(title.toLowerCase())).map((title) => `[[${title}]]`);
  const body = `${[text.trim(), added.join('\n')].filter(Boolean).join('\n\n')}\n`;
  const now = new Date();
  const content = serializeNote({ fm: { type: 'fleeting', created_at: now.toISOString(), links: extractLinks(body) }, body });
  await mkdir(path.join(NOTES_DIR, 'fleeting'), { recursive: true });
  for (let n = 1; ; n++) {
    const name = `${timestampName(now)}${n > 1 ? `-${n}` : ''}`;
    try {
      await writeFile(path.join(NOTES_DIR, 'fleeting', `${name}.md`), content, { encoding: 'utf8', flag: 'wx' });
    } catch (err) {
      if (err.code === 'EEXIST') continue;
      throw err;
    }
    await commit(`Add fleeting note ${name}`);
    return `fleeting/${name}.md`;
  }
}

// ---- http ----

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 8e6) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch (err) { reject(err); }
    });
  });

function authorised(req, url) {
  if (!TOKEN) return true;
  const header = req.headers.authorization || '';
  return url.searchParams.get('t') === TOKEN || header === `Bearer ${TOKEN}`;
}

/** The browser names the page a write comes from. Only this app's own pages may make one. */
function crossSite(req) {
  const { origin, host } = req.headers;
  if (!origin || req.method === 'GET' || req.method === 'HEAD') return false;
  try { return new URL(origin).host !== host; } catch { return true; }
}

async function api(req, res, url) {
  if (crossSite(req)) return json(res, 403, { message: 'Cross-site request refused.' });
  const route = url.pathname.slice('/api/'.length);

  if (route === 'health') {
    return json(res, 200, { ok: true, notes: NOTES_DIR, git: hasGit, remote: hasRemote && PUSH });
  }

  if (!authorised(req, url)) return json(res, 401, { message: 'Bad or missing token.' });

  if (route === 'tree' && req.method === 'GET') return json(res, 200, { tree: await listNotes() });

  if (route === 'file') {
    // GET carries the path in the query string; PUT and DELETE may carry it in the body.
    const body = req.method === 'GET' ? {} : await readBody(req);
    const wanted = url.searchParams.get('path') ?? body.path;
    const target = safePath(wanted, req.method === 'GET' ? READABLE : WRITABLE);
    if (!target) return json(res, 400, { message: 'Path not allowed.' });
    const current = await readNote(target).catch(() => null);

    if (req.method === 'GET') {
      return current ? json(res, 200, current) : json(res, 404, { message: 'Not Found' });
    }

    if (req.method === 'PUT') {
      // The same contract the app already expects from GitHub: a create must not carry a sha,
      // and an update's sha must match what is on disk.
      if (current && !body.sha) return json(res, 422, { message: 'Invalid request.\n\n"sha" wasn\'t supplied.' });
      if (current && body.sha !== current.sha) return json(res, 409, { message: `${target.clean} does not match ${body.sha}` });
      const sha = await writeNote(target, String(body.text ?? ''));
      await commit(body.message || `Update ${target.clean}`);
      return json(res, 200, { sha });
    }

    if (req.method === 'DELETE') {
      if (!current) return json(res, 404, { message: 'Not Found' });
      if (body.sha && body.sha !== current.sha) return json(res, 409, { message: 'does not match' });
      await rm(target.full);
      await commit(body.message || `Delete ${target.clean}`);
      return json(res, 200, { ok: true });
    }
  }

  if (route === 'commit' && req.method === 'POST') {
    const body = await readBody(req);
    const changes = Array.isArray(body.changes) ? body.changes : [];
    for (const change of changes) {
      const target = safePath(change.path, WRITABLE);
      if (!target) return json(res, 400, { message: `Path not allowed: ${change.path}` });
      if (change.remove) await rm(target.full, { force: true });
      else await writeNote(target, String(change.content ?? ''));
    }
    await commit(body.message || 'Update notes');
    return json(res, 200, { ok: true, applied: changes.length });
  }

  if (route === 'capture' && req.method === 'POST') {
    const { text, links = [] } = await readBody(req);
    const valid = typeof text === 'string' && text.trim() && Array.isArray(links)
      && links.every((title) => typeof title === 'string' && LINK_TITLE.test(title));
    if (!valid) return json(res, 400, { message: 'Bad note.' });
    return json(res, 200, { path: await captureNote(text, links) });
  }

  if (route === 'draft' && req.method === 'PUT') {
    const { name, board, text } = await readBody(req);
    if (!DRAFT_NAME.test(name || '') || !BOARD_ID.test(board || '') || typeof text !== 'string') {
      return json(res, 400, { message: 'Bad draft.' });
    }
    return json(res, 200, { file: await writeDraft(name, board, text) });
  }

  if (route === 'history' && req.method === 'GET') {
    const target = safePath(url.searchParams.get('path'), READABLE);
    if (!target) return json(res, 400, { message: 'Path not allowed.' });
    if (!hasGit) return json(res, 200, { date: null });
    const skip = url.searchParams.get('skip') || '';
    const log = await git(['log', '-20', '--format=%cI%x00%s', '--', target.clean]);
    const line = log.out.split('\n').find((entry) => {
      const [, subject = ''] = entry.split('\0');
      return entry && (!skip || !subject.startsWith(skip));
    });
    return json(res, 200, { date: line ? line.split('\0')[0] : null });
  }

  return json(res, 404, { message: 'No such endpoint.' });
}

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel.endsWith('/')) rel += 'index.html';
  const full = path.resolve(APP_DIR, `.${rel}`);
  if (!full.startsWith(APP_DIR)) return json(res, 403, { message: 'Nope.' });
  const info = await stat(full).catch(() => null);
  if (!info?.isFile()) {
    // Unknown path: hand back the app so its hash router can deal with it.
    return serveFile(res, path.join(APP_DIR, 'index.html'));
  }
  return serveFile(res, full);
}

function serveFile(res, full) {
  res.writeHead(200, {
    'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  createReadStream(full).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else await serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    json(res, 500, { message: err.message });
  }
});

const start = async () => {
  for (const folder of NOTE_FOLDERS) await mkdir(path.join(NOTES_DIR, folder), { recursive: true });
  hasGit = (await git(['rev-parse', '--is-inside-work-tree'])).out === 'true';
  hasRemote = hasGit && (await git(['remote'])).out !== '';
  server.listen(PORT, HOST, () => {
    console.log(`Zettel: http://localhost:${PORT}`);
    console.log(`  notes  ${NOTES_DIR}`);
    console.log(`  drafts ${DRAFTS_DIR}`);
    console.log(`  git    ${hasGit ? (hasRemote && PUSH ? 'commit + push' : 'commit only') : 'off (not a repo)'}`);
    console.log(`  token  ${TOKEN ? 'required' : 'not set — anyone who can reach this port can read and write'}`);
  });
};

start();
