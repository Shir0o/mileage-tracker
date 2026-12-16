/**
 * Selection state for bulk review. Pure functions over an immutable value, so
 * the rules (toggle, select all, shift-click range, reset) are testable without
 * React; `useBulkSelection` is the thin hook the Review screen uses.
 */

import { useCallback, useMemo, useState } from 'react';

/** The backend caps a batch at 200 trips, so a selection can never be larger. */
export const MAX_SELECTION = 200;

export interface BulkSelection {
  readonly ids: ReadonlySet<string>;
  /** The last row clicked without Shift; a Shift-click selects the range from here. */
  readonly anchor: string | null;
}

export const EMPTY_SELECTION: BulkSelection = { ids: new Set(), anchor: null };

export interface ToggleOptions {
  /** Shift-click: select (or clear) every row between the anchor and this one. */
  range?: boolean;
  max?: number;
}

/**
 * Toggles one row. With `range` and an anchor still in view, every row between
 * the anchor and `id` takes the state `id` is moving to. A change that would
 * pass `max` selects rows in list order until the limit is reached.
 */
export function toggleSelection(
  selection: BulkSelection,
  id: string,
  orderedIds: readonly string[],
  { range = false, max = MAX_SELECTION }: ToggleOptions = {},
): BulkSelection {
  const target = orderedIds.indexOf(id);
  if (target === -1) {
    return selection;
  }
  const select = !selection.ids.has(id);
  const anchorIndex = range && selection.anchor !== null ? orderedIds.indexOf(selection.anchor) : -1;
  const affected =
    anchorIndex === -1
      ? [id]
      : orderedIds.slice(Math.min(anchorIndex, target), Math.max(anchorIndex, target) + 1);

  const ids = new Set(selection.ids);
  for (const affectedId of affected) {
    if (!select) {
      ids.delete(affectedId);
    } else if (ids.size < max) {
      ids.add(affectedId);
    }
  }
  return { ids, anchor: id };
}

/** Selects the first `max` rows of the list; the rest stay as they were. */
export function selectAll(
  selection: BulkSelection,
  orderedIds: readonly string[],
  max: number = MAX_SELECTION,
): BulkSelection {
  const ids = new Set(selection.ids);
  for (const id of orderedIds) {
    if (ids.size >= max) {
      break;
    }
    ids.add(id);
  }
  return { ids, anchor: selection.anchor };
}

/** True when every row in the list is selected, or the selection is full. */
export function isAllSelected(
  selection: BulkSelection,
  orderedIds: readonly string[],
  max: number = MAX_SELECTION,
): boolean {
  if (orderedIds.length === 0) {
    return false;
  }
  const covered = orderedIds.filter((id) => selection.ids.has(id)).length;
  return covered === orderedIds.length || covered >= max;
}

/** Drops anything no longer in the list, e.g. after the page reloads. */
export function pruneSelection(selection: BulkSelection, orderedIds: readonly string[]): BulkSelection {
  const present = new Set(orderedIds);
  const ids = [...selection.ids].filter((id) => present.has(id));
  const anchor = selection.anchor !== null && present.has(selection.anchor) ? selection.anchor : null;
  if (ids.length === selection.ids.size && anchor === selection.anchor) {
    return selection;
  }
  return { ids: new Set(ids), anchor };
}

/** Selected ids in list order, which is the order the batch is sent in. */
export function selectedInOrder(selection: BulkSelection, orderedIds: readonly string[]): string[] {
  return orderedIds.filter((id) => selection.ids.has(id));
}

/**
 * Selection for a list that can be replaced. Changing `resetKey` (the filter,
 * a reload) clears it; any other change to `orderedIds` (older drives loaded,
 * a row removed) only prunes ids that are gone.
 */
export function useBulkSelection(orderedIds: readonly string[], resetKey: string) {
  const [state, setState] = useState<{ key: string; selection: BulkSelection }>({
    key: resetKey,
    selection: EMPTY_SELECTION,
  });
  // Derived during render so a filter change never shows a stale checkmark.
  const selection = state.key === resetKey ? state.selection : EMPTY_SELECTION;
  const pruned = useMemo(() => pruneSelection(selection, orderedIds), [selection, orderedIds]);

  const toggle = useCallback(
    (id: string, options?: ToggleOptions) =>
      setState({ key: resetKey, selection: toggleSelection(pruned, id, orderedIds, options) }),
    [pruned, orderedIds, resetKey],
  );
  const selectEvery = useCallback(
    () => setState({ key: resetKey, selection: selectAll(pruned, orderedIds) }),
    [pruned, orderedIds, resetKey],
  );
  const clear = useCallback(() => setState({ key: resetKey, selection: EMPTY_SELECTION }), [resetKey]);

  return {
    selection: pruned,
    selectedIds: selectedInOrder(pruned, orderedIds),
    toggle,
    selectAll: selectEvery,
    clear,
  };
}
