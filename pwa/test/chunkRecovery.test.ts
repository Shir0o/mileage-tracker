import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attemptChunkReload, clearChunkReload } from '../src/chunkRecovery';

beforeEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('chunk reload recovery', () => {
  it('reloads once and then refuses immediate loops', () => {
    const reload = vi.fn();
    expect(attemptChunkReload({ now: 1_000, reload })).toBe(true);
    expect(attemptChunkReload({ now: 2_000, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);

    expect(attemptChunkReload({ now: 31_000, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('allows recovery again after a chunk loads successfully', () => {
    const reload = vi.fn();
    expect(attemptChunkReload({ now: 1_000, reload })).toBe(true);
    clearChunkReload();
    expect(attemptChunkReload({ now: 2_000, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not reload while offline', () => {
    expect(attemptChunkReload({ online: false })).toBe(false);
    expect(sessionStorage.getItem('mileage.chunkReloadAt')).toBeNull();
  });
});
