// A draft board: notes as cards, arrows for what leads to what. Pure functions, no DOM.
// Permanent notes are the sections. A fleeting note is something that happened: it has no heading of its own
// and is read as part of the note it follows.
//   card  { path, title, x, y, mode: 'text' | 'link' }     arrow { from, to }   (both are card paths)
import { uniqueReferences } from './note.js';

const byRow = (a, b) => a.y - b.y || a.x - b.x;
const byColumn = (a, b) => a.x - b.x || a.y - b.y;

export const isFleetingCard = (card) => card.path.startsWith('fleeting/');

/** Whether following arrows from one card reaches another. */
export function leadsTo(arrows, from, to) {
  const seen = new Set();
  const queue = [from];
  while (queue.length) {
    const path = queue.pop();
    if (path === to) return true;
    if (seen.has(path)) continue;
    seen.add(path);
    for (const a of arrows) if (a.from === path) queue.push(a.to);
  }
  return false;
}

/**
 * Cards in the order they will be read, each with its heading level.
 * A line of cards stays at one level. Where a card splits, each branch is read through in turn, left to
 * right, one level down; where branches meet again, the level comes back up. Fleeting notes come straight
 * after the card they follow and do not count as a branch. Cards nothing leads to start the text, top to bottom.
 */
export function readingOrder(cards, arrows) {
  const byPath = new Map(cards.map((c) => [c.path, c]));
  const live = arrows.filter((a) => byPath.has(a.from) && byPath.has(a.to));
  const into = (path) => live.filter((a) => a.to === path);
  const outOf = (path) => live.filter((a) => a.from === path);
  const splits = (path) => outOf(path).filter((a) => !isFleetingCard(byPath.get(a.to))).length > 1;
  const levels = new Map();
  const order = [];

  const visit = (card) => {
    if (levels.has(card.path)) return;
    const parents = into(card.path);
    let level = 2;
    if (parents.length === 1) level = levels.get(parents[0].from) + (splits(parents[0].from) && !isFleetingCard(card) ? 1 : 0);
    else if (parents.length) level = Math.min(...parents.map((a) => levels.get(a.from))) - 1;
    level = Math.max(2, Math.min(4, level));
    levels.set(card.path, level);
    order.push({ card, level });
    const next = outOf(card.path).map((a) => byPath.get(a.to))
      .sort((a, b) => isFleetingCard(b) - isFleetingCard(a) || byColumn(a, b));
    // A card where branches meet waits until the last of them has been read.
    for (const child of next) if (into(child.path).every((a) => levels.has(a.from))) visit(child);
  };

  cards.filter((c) => !into(c.path).length).sort(byRow).forEach(visit);
  return order;
}

/** The Markdown md-stylizer receives. Each permanent note is a [[link]] back to Zettel, with its text under it. */
export function boardMarkdown({ id, title, cards, arrows }, noteFor) {
  const found = cards.filter((c) => noteFor(c.path));
  const order = readingOrder(found, arrows);
  const parts = [`---\ntitle: ${JSON.stringify(title)}\nzettel_board: ${id}\n---`];
  for (const { card, level } of order) {
    const note = noteFor(card.path);
    if (isFleetingCard(card)) parts.push(note.body.trim());
    else if (card.mode === 'link') parts.push(`[[${note.title}]]`);
    else parts.push(`${'#'.repeat(level)} [[${note.title}]]`, note.body.trim());
  }
  const references = uniqueReferences(order.flatMap(({ card }) => noteFor(card.path).references));
  if (references.length) parts.push('## References', references.map((r) => `- ${r}`).join('\n'));
  return `${parts.filter(Boolean).join('\n\n')}\n`;
}
