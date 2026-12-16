import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_SELECTION,
  MAX_SELECTION,
  isAllSelected,
  pruneSelection,
  selectAll,
  selectedInOrder,
  toggleSelection,
  useBulkSelection,
} from '../src/bulkSelection';

const IDS = ['a', 'b', 'c', 'd', 'e', 'f'];

function selected(selection: { ids: ReadonlySet<string> }): string[] {
  return [...selection.ids].sort();
}

describe('toggleSelection', () => {
  it('selects and deselects one row and remembers it as the anchor', () => {
    const on = toggleSelection(EMPTY_SELECTION, 'b', IDS);
    expect(selected(on)).toEqual(['b']);
    expect(on.anchor).toBe('b');

    const off = toggleSelection(on, 'b', IDS);
    expect(selected(off)).toEqual([]);
    expect(off.anchor).toBe('b');
  });

  it('does not mutate the previous selection', () => {
    const before = toggleSelection(EMPTY_SELECTION, 'a', IDS);
    toggleSelection(before, 'b', IDS);
    expect(selected(before)).toEqual(['a']);
    expect(selected(EMPTY_SELECTION)).toEqual([]);
  });

  it('ignores an id that is not in the list', () => {
    expect(toggleSelection(EMPTY_SELECTION, 'zzz', IDS)).toBe(EMPTY_SELECTION);
  });

  it('selects the range from the anchor to the shift-clicked row, in either direction', () => {
    const anchored = toggleSelection(EMPTY_SELECTION, 'b', IDS);
    expect(selected(toggleSelection(anchored, 'e', IDS, { range: true }))).toEqual(['b', 'c', 'd', 'e']);

    const upward = toggleSelection(toggleSelection(EMPTY_SELECTION, 'e', IDS), 'c', IDS, { range: true });
    expect(selected(upward)).toEqual(['c', 'd', 'e']);
    expect(upward.anchor).toBe('c');
  });

  it('shift-clicking a selected row clears the range up to it', () => {
    let selection = toggleSelection(EMPTY_SELECTION, 'a', IDS);
    selection = toggleSelection(selection, 'e', IDS, { range: true });
    expect(selected(selection)).toEqual(['a', 'b', 'c', 'd', 'e']);

    selection = toggleSelection(selection, 'c', IDS, { range: true });
    expect(selected(selection)).toEqual(['a', 'b']);
  });

  it('keeps unrelated rows when extending a range', () => {
    let selection = toggleSelection(EMPTY_SELECTION, 'a', IDS);
    selection = toggleSelection(selection, 'e', IDS);
    selection = toggleSelection(selection, 'c', IDS, { range: true });
    expect(selected(selection)).toEqual(['a', 'c', 'd', 'e']);
  });

  it('treats a shift-click with no anchor as a plain toggle', () => {
    expect(selected(toggleSelection(EMPTY_SELECTION, 'c', IDS, { range: true }))).toEqual(['c']);
  });

  it('treats a shift-click whose anchor left the list as a plain toggle', () => {
    const anchored = toggleSelection(EMPTY_SELECTION, 'a', IDS);
    expect(selected(toggleSelection(anchored, 'd', ['b', 'c', 'd'], { range: true }))).toEqual(['a', 'd']);
  });

  it('never selects past the limit, taking rows in list order', () => {
    const anchored = toggleSelection(EMPTY_SELECTION, 'a', IDS, { max: 3 });
    const ranged = toggleSelection(anchored, 'f', IDS, { range: true, max: 3 });
    expect(selected(ranged)).toEqual(['a', 'b', 'c']);
    expect(selected(toggleSelection(ranged, 'e', IDS, { max: 3 }))).toEqual(['a', 'b', 'c']);
  });
});

describe('selectAll', () => {
  it('selects every row in the list', () => {
    expect(selected(selectAll(EMPTY_SELECTION, IDS))).toEqual(IDS);
  });

  it('stops at the limit and keeps what was already selected', () => {
    const start = toggleSelection(EMPTY_SELECTION, 'f', IDS);
    expect(selected(selectAll(start, IDS, 3))).toEqual(['a', 'b', 'f']);
  });

  it('defaults the limit to the backend batch cap', () => {
    const many = Array.from({ length: MAX_SELECTION + 25 }, (_, index) => `id-${index}`);
    expect(selectAll(EMPTY_SELECTION, many).ids.size).toBe(MAX_SELECTION);
  });
});

describe('isAllSelected', () => {
  it('is false for an empty list and for a partial selection', () => {
    expect(isAllSelected(EMPTY_SELECTION, [])).toBe(false);
    expect(isAllSelected(toggleSelection(EMPTY_SELECTION, 'a', IDS), IDS)).toBe(false);
  });

  it('is true once every row, or the limit, is covered', () => {
    expect(isAllSelected(selectAll(EMPTY_SELECTION, IDS), IDS)).toBe(true);
    expect(isAllSelected(selectAll(EMPTY_SELECTION, IDS, 3), IDS, 3)).toBe(true);
  });
});

describe('pruneSelection and selectedInOrder', () => {
  it('drops ids and an anchor that are no longer listed', () => {
    const selection = toggleSelection(selectAll(EMPTY_SELECTION, IDS), 'a', IDS);
    const pruned = pruneSelection(selection, ['b', 'c']);
    expect(selected(pruned)).toEqual(['b', 'c']);
    expect(pruned.anchor).toBeNull();
  });

  it('returns the same object when nothing changed', () => {
    const selection = toggleSelection(EMPTY_SELECTION, 'a', IDS);
    expect(pruneSelection(selection, IDS)).toBe(selection);
  });

  it('lists selected ids in list order', () => {
    let selection = toggleSelection(EMPTY_SELECTION, 'e', IDS);
    selection = toggleSelection(selection, 'b', IDS);
    expect(selectedInOrder(selection, IDS)).toEqual(['b', 'e']);
  });
});

describe('useBulkSelection', () => {
  it('toggles, selects all and clears', () => {
    const { result } = renderHook(() => useBulkSelection(IDS, 'unreviewed:0'));
    act(() => result.current.toggle('c'));
    expect(result.current.selectedIds).toEqual(['c']);
    act(() => result.current.toggle('e', { range: true }));
    expect(result.current.selectedIds).toEqual(['c', 'd', 'e']);
    act(() => result.current.selectAll());
    expect(result.current.selectedIds).toEqual(IDS);
    act(() => result.current.clear());
    expect(result.current.selectedIds).toEqual([]);
  });

  it('resets when the filter key changes', () => {
    const { result, rerender } = renderHook(({ key }) => useBulkSelection(IDS, key), {
      initialProps: { key: 'unreviewed:0' },
    });
    act(() => result.current.selectAll());
    expect(result.current.selectedIds).toHaveLength(IDS.length);

    rerender({ key: 'all:0' });
    expect(result.current.selectedIds).toEqual([]);
    act(() => result.current.toggle('a'));
    expect(result.current.selectedIds).toEqual(['a']);
  });

  it('prunes ids that disappear when the page is replaced, and keeps the rest when more load', () => {
    const { result, rerender } = renderHook(({ ids }) => useBulkSelection(ids, 'all:0'), {
      initialProps: { ids: IDS },
    });
    act(() => result.current.selectAll());

    rerender({ ids: [...IDS, 'g', 'h'] });
    expect(result.current.selectedIds).toEqual(IDS);

    rerender({ ids: ['c', 'd', 'x'] });
    expect(result.current.selectedIds).toEqual(['c', 'd']);
  });
});
