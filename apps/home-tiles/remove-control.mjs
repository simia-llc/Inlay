// Removing a tile from the grid itself, in both editors: a remove button on the selected tile, and the Delete or
// Backspace key on a focused tile. Nothing is stored until the editor's Save; Undo changes or Discard changes brings the
// tile back.

// 24 px: the smallest target size WCAG 2.2 asks for (2.5.8, Target Size Minimum).
export const REMOVE_SIZE = 24;

// Delete or Backspace with no modifier. A held key repeats; only the first press removes, so one press removes one tile.
export function isRemoveKey(event) {
  return (event.key === 'Delete' || event.key === 'Backspace')
    && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.repeat;
}

// The button sits in the tile's upper right corner, 3 px below its top edge and 6 px past its right edge. Its own resize
// handle is the lower right corner (the lowest 13 px), so on a one-row tile of 44 px or more the two stay at least 4 px
// apart, and nothing reaches the resize handle of the tile above. The 6 px past the edge cover only the top left corner
// of a tile to the right, where no handle is. rowHeight: pixels, or a CSS length such as var(--cell).
// With a CSS length the rows can be shorter than that (a narrow editor): a tile less than 44 px tall has its button in
// its upper left corner instead, 3 px in from the top and left edges, clear of its own resize handle. The button keeps
// its size; on a very short tile it may reach the upper left corner of the tile below, where no handle is either. The
// choice is made in CSS (the clamp is 0 from 44 px up), so it follows the grid's width without a redraw.
export function removeSpot(at, columns, rowHeight) {
  const right = `${(at.x + at.w) / columns * 100}%`;
  if (typeof rowHeight === 'number') return { left: `calc(${right} - ${REMOVE_SIZE - 6}px)`, top: `${at.y * rowHeight + 3}px` };
  const toLeft = `clamp(0px, (44px - ${at.h} * ${rowHeight}) * 1000, ${at.w} * ${rowHeight} - ${REMOVE_SIZE - 3}px)`;
  return { left: `calc(${right} - ${REMOVE_SIZE - 6}px - ${toLeft})`, top: `calc(${at.y} * ${rowHeight} + 3px)` };
}

// The remove button for one tile. make is the editor's element helper; at is the tile's box in grid columns and rows.
export function removeButton(make, { at, columns, rowHeight, title, disabled, onRemove }) {
  const label = `Remove ${title}`;
  const node = make('button', { type: 'button', className: 'tile-remove', textContent: '×', ariaLabel: label, title: label, disabled });
  Object.assign(node.style, removeSpot(at, columns, rowHeight));
  node.onclick = onRemove;
  // The button is over the tile: a press on it must not start a drag of the tile.
  node.onpointerdown = event => event.stopPropagation();
  return node;
}

export const removedMessage = title => `Removed ${title}. Nothing is stored until you choose Save.`;
