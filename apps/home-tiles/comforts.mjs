// Editing aids shared by both Home Tiles editors: one-step undo and redo, Arrange, and the keys that move and size the
// selected tile. No page code here, so the rules can be tested on their own.
import { COLUMNS, keyOf } from './layout.mjs';

const covers = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
// Packs the tiles tightly from the top left, closing the gaps between them across and down. Each keeps its size, and
// they keep their reading order (top to bottom, then left to right): a tile goes to the first free place at or after
// the place of the tile before it. still: tiles that keep their place (Kinetic tiles on a published layout); the others
// go around them. A tile that is already where it would go is returned as the same object.
// Only rows where a tile ends (and the row after the last place) and columns where a tile ends are tried: the first free
// place is always at one of them, so a tall tile costs no more than a short one.
export function arrange(items, still = []) {
  const settled = [...still];
  let row = 0, column = 0;
  const ascending = values => [...new Set(values)].sort((a, b) => a - b);
  return [...items].sort((a, b) => a.y - b.y || a.x - b.x).map(one => {
    const w = Math.min(COLUMNS, one.w);
    for (const y of ascending([row, row + 1, ...settled.map(other => other.y + other.h).filter(y => y > row)])) {
      const least = y === row ? column : 0;
      for (const x of ascending([least, ...settled.map(other => other.x + other.w)]).filter(x => x >= least && x + w <= COLUMNS)) {
        const box = { x, y, w, h: one.h };
        if (settled.some(other => covers(box, other))) continue;
        const next = x === one.x && y === one.y ? one : { ...one, x, y };
        settled.push(next);
        row = y; column = x;
        return next;
      }
    }
    // Not reached: at the row below every tile nothing is in the way.
    throw Error('Arrange found no place for a tile.');
  });
}
// Whether Arrange would change anything.
export const canArrange = (items, still = []) => arrange(items, still).some(one => !items.includes(one));

// The page's states since it was read, for Undo and Redo. A state is { content, ...extra }: content is the text that
// decides whether two states differ (what a save would store), the rest is restored with it (the tab shown).
// Every state since the page was read is kept: nothing is dropped while the page is open.
export function createHistory() {
  let states = [], at = -1;
  return {
    reset(state) { states = [state]; at = 0; },
    // Adds the state after the current one when its content changed, dropping any states that were undone.
    record(state) {
      if (at < 0 || states[at].content === state.content) return false;
      states = states.slice(0, at + 1);
      states.push(state);
      at++;
      return true;
    },
    undo() { return at > 0 ? states[--at] : null; },
    redo() { return at < states.length - 1 ? states[++at] : null; },
    get canUndo() { return at > 0; },
    get canRedo() { return at >= 0 && at < states.length - 1; },
    // The state the page was read in, which needs no save.
    get first() { return states[0] ?? null; },
    get current() { return states[at] ?? null; }
  };
}

const typing = target => !!target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
// Ctrl+Z undoes; Ctrl+Y and Ctrl+Shift+Z redo (Cmd on a Mac). A field keeps its own undo for the text typed into it.
export function historyKey(event) {
  if (event.altKey || !(event.ctrlKey || event.metaKey) || typing(event.target)) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';
  return null;
}

// An arrow key moves the selected tile one cell; with Shift it changes the tile's width or height by one.
export function arrowStep(event) {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!step) return null;
  return event.shiftKey ? { w: step[0], h: step[1] } : { x: step[0], y: step[1] };
}
// The values an arrow step gives a tile at box.
export const stepped = (box, step) => Object.fromEntries(Object.entries(step).filter(([, by]) => by).map(([name, by]) => [name, box[name] + by]));

// The size limits for a change: a move (no w or h in values) keeps the tile's stored size, so a tile Kinetic stored
// smaller or larger than its type allows (a one-row text header) is not resized by moving it; a resize uses limits.
export const limitsFor = (item, values, limits = {}) => ('w' in values || 'h' in values) ? limits
  : { minWidth: item.w, maxWidth: item.w, minHeight: item.h, maxHeight: item.h };

const boxes = items => JSON.stringify(items.map(one => [keyOf(one), one.x, one.y, one.w, one.h]).sort());
// A run of arrow moves of one tile places every step from the tab as it was before the run, so a tile pushed aside by
// one step returns when the moved tile moves away again. The run ends when another tile, tab or group is used, or when
// anything else changed the tab since the last step. Only each tile's place and size from the start are kept: they are
// laid over the tiles as they are now, so a tile's other settings and the Kinetic row it edits are always the current ones.
export function createArrowRun() {
  let run = null;
  return {
    // The tiles to place this step from: context names the tab or group, key the moved tile, items the tiles there now.
    from(context, key, items) {
      if (!run || run.context !== context || run.key !== key || run.after !== boxes(items))
        run = { context, key, start: new Map(items.map(({ x, y, w, h, ...one }) => [keyOf(one), { x, y, w, h }])) };
      return items.map(one => ({ ...one, ...run.start.get(keyOf(one)) }));
    },
    // Called with the tiles there after the step.
    placed(items) { if (run) run.after = boxes(items); },
    end() { run = null; }
  };
}

// Said in both editors' hints (index.html holds the same words for the editor above).
export const MOVE_HINT = 'Arrow keys move the selected tile; Shift and an arrow change its size. Ctrl+Z undoes a change and Ctrl+Y redoes it.';
