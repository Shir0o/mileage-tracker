import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionExpiredError, batchUpdateTrips, restoreTrips } from '../src/api';

function mockFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('batch trip API', () => {
  it('sends ids and fields to PATCH /api/trips/batch and returns the undo payload', async () => {
    const previous = [
      { id: 'fixture-1', category: 'unassigned', purpose_note: null, review_status: 'unreviewed', reviewed_at: null },
    ];
    const fetchMock = mockFetch(200, { updated: [{ id: 'fixture-1' }], previous });

    const result = await batchUpdateTrips(['fixture-1'], { category: 'business' });

    expect(result.previous).toEqual(previous);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/trips/batch');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({ ids: ['fixture-1'], fields: { category: 'business' } });
  });

  it('sends the previous states back as a restore and returns the restored trips', async () => {
    const previous = [
      { id: 'fixture-1', category: 'personal' as const, purpose_note: 'x', review_status: 'reviewed' as const, reviewed_at: '2026-01-01T00:00:00.000Z' },
    ];
    const fetchMock = mockFetch(200, { updated: [{ id: 'fixture-1' }], previous: [] });

    const restored = await restoreTrips(previous);

    expect(restored).toEqual([{ id: 'fixture-1' }]);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ restore: previous });
  });

  it('raises SessionExpiredError when Access rejects the request', async () => {
    mockFetch(401, { error: { code: 'unauthorized', message: 'no' } });
    await expect(batchUpdateTrips(['fixture-1'], { category: 'business' })).rejects.toBeInstanceOf(
      SessionExpiredError,
    );
  });

  it('raises a plain error for a server failure', async () => {
    mockFetch(404, { error: { code: 'trip_not_found', message: 'gone' } });
    await expect(batchUpdateTrips(['fixture-1'], { category: 'business' })).rejects.toThrow(/404/);
  });

  it("keeps the server's error code and message on the thrown error", async () => {
    mockFetch(404, { error: { code: 'trip_not_found', message: 'gone' } });
    await expect(batchUpdateTrips(['fixture-1'], { category: 'business' })).rejects.toMatchObject({
      status: 404,
      code: 'trip_not_found',
      detail: 'gone',
    });
  });
});
